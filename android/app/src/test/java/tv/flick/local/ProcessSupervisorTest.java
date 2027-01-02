package tv.flick.local;

import org.junit.Test;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import static org.junit.Assert.*;

public class ProcessSupervisorTest {
    @Test public void transferOnlyRequestsImmediateHeapPageReclamation() {
        assertEquals("madvdontneed=1", TransferProcessSupervisor.reclaimDebugFlags(null));
        assertEquals("madvdontneed=1", TransferProcessSupervisor.reclaimDebugFlags(""));
        assertEquals("gctrace=1,scavtrace=1,madvdontneed=1", TransferProcessSupervisor.reclaimDebugFlags("gctrace=1,madvdontneed=0,scavtrace=1,madvdontneed=1"));
    }
    private static final CoreProcessSupervisor.Listener CORE = new CoreProcessSupervisor.Listener() {
        public void stopped() {}
        public void log(String line) {}
    };

    private static class FakeProcess extends Process {
        final PipedInputStream input = new PipedInputStream();
        final PipedOutputStream output;
        final CountDownLatch stopped = new CountDownLatch(1);
        FakeProcess() throws IOException { output = new PipedOutputStream(input); }
        void line(String value) throws IOException {
            output.write((value + "\n").getBytes(StandardCharsets.UTF_8));
            output.flush();
        }
        @Override public OutputStream getOutputStream() { return new ByteArrayOutputStream(); }
        @Override public InputStream getInputStream() { return input; }
        @Override public InputStream getErrorStream() { return input; }
        @Override public int waitFor() throws InterruptedException { stopped.await(); return 0; }
        @Override public int exitValue() {
            if (stopped.getCount() != 0) throw new IllegalThreadStateException();
            return 0;
        }
        @Override public void destroy() {
            stopped.countDown();
            try { output.close(); } catch (IOException ignored) {}
        }
    }

    private static void await(BooleanSupplier condition) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(4);
        while (!condition.getAsBoolean() && System.nanoTime() < deadline) Thread.sleep(10);
        assertTrue(condition.getAsBoolean());
    }

    @Test public void slowLaunchIsSingleFlightAndCloseKillsLateChild() throws Exception {
        CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1);
        AtomicInteger launches = new AtomicInteger();
        FakeProcess child = new FakeProcess();
        CoreProcessSupervisor supervisor = new CoreProcessSupervisor(instance -> {
            launches.incrementAndGet();
            entered.countDown();
            // Simulate native launch completing even after the Java worker is interrupted.
            for (;;) {
                try { release.await(); break; }
                catch (InterruptedException ignored) {}
            }
            child.line("FLICK_TV_READY 12345 " + instance);
            return child;
        }, CORE, 1000);
        try {
            assertTrue(supervisor.ensureRunning());
            assertTrue(entered.await(2, TimeUnit.SECONDS));
            assertTrue(supervisor.ensureRunning());
            assertNull(supervisor.endpoint());
            assertEquals(1, launches.get());
            supervisor.close();
            release.countDown();
            assertTrue(child.stopped.await(2, TimeUnit.SECONDS));
            assertNull(supervisor.endpoint());
            assertFalse(supervisor.ensureRunning());
        } finally { release.countDown(); supervisor.close(); child.destroy(); }
    }

    @Test public void stateDirectorySlotWaitsForOldProcessExitBeforeLaunch() throws Exception {
        ProcessCleanup.Slot slot = new ProcessCleanup.Slot();
        FakeProcess old = new FakeProcess(), replacement = new FakeProcess();
        CountDownLatch entered = new CountDownLatch(1), launched = new CountDownLatch(1);
        slot.launch(instance -> old, "old");
        Thread worker = new Thread(() -> {
            entered.countDown();
            try {
                slot.launch(instance -> { launched.countDown(); return replacement; }, "new");
            } catch (IOException failure) { throw new AssertionError(failure); }
        });
        worker.start();
        try {
            assertTrue(entered.await(2, TimeUnit.SECONDS));
            assertFalse(launched.await(150, TimeUnit.MILLISECONDS));
            old.destroy();
            assertTrue(launched.await(2, TimeUnit.SECONDS));
        } finally { old.destroy(); replacement.destroy(); worker.join(2000); }
    }

    @Test public void readinessTimeoutDestroysOldCoreAndRetryUsesNewIdentity() throws Exception {
        FakeProcess first = new FakeProcess(), second = new FakeProcess();
        AtomicInteger launches = new AtomicInteger();
        CoreProcessSupervisor supervisor = new CoreProcessSupervisor(instance -> {
            if (launches.getAndIncrement() == 0) {
                first.line("FLICK_TV_READY 12345 wrong-instance");
                return first;
            }
            second.line("FLICK_TV_READY 23456 " + instance);
            return second;
        }, CORE, 1000);
        try {
            supervisor.ensureRunning();
            await(supervisor::failed);
            assertTrue(first.stopped.await(2, TimeUnit.SECONDS));
            assertNull(supervisor.endpoint());
            supervisor.ensureRunning();
            await(() -> supervisor.endpoint() != null);
            assertEquals("http://127.0.0.1:23456/", supervisor.endpoint().url);
            supervisor.invalidate("obsolete-core-instance");
            assertNotNull(supervisor.endpoint());
            supervisor.invalidate(supervisor.endpoint().instance);
            assertNull(supervisor.endpoint());
            assertTrue(supervisor.failed());
            assertTrue(second.stopped.await(2, TimeUnit.SECONDS));
        } finally { supervisor.close(); first.destroy(); second.destroy(); }
    }

    @Test public void sidecarTimeoutAndDeathInvalidateCoreWithoutStaleEndpoint() throws Exception {
        FakeProcess first = new FakeProcess(), second = new FakeProcess(), core = new FakeProcess();
        AtomicInteger launches = new AtomicInteger();
        CoreProcessSupervisor supervisor = new CoreProcessSupervisor(instance -> {
            core.line("FLICK_TV_READY 34567 " + instance);
            return core;
        }, CORE, 1000);
        TransferProcessSupervisor transfer = new TransferProcessSupervisor(instance -> {
            if (launches.getAndIncrement() == 0) {
                first.line("FLICK_TV_TRANSFERD_READY 12345 wrong-instance");
                return first;
            }
            second.line("FLICK_TV_TRANSFERD_READY 23456 " + instance);
            return second;
        }, new TransferProcessSupervisor.Listener() {
            public void log(String line) {}
            public void stopped(TransferProcessSupervisor.ReadyEndpoint endpoint) { supervisor.invalidate(); }
        }, 1000);
        try {
            assertFalse(transfer.ensureRunning());
            assertTrue(first.stopped.await(2, TimeUnit.SECONDS));
            assertNull(transfer.endpoint());
            assertFalse("failed before readiness must not invalidate a degraded core", supervisor.failed());
            assertTrue(transfer.ensureRunning());
            assertEquals("http://127.0.0.1:23456", transfer.endpoint());
            assertTrue(transfer.ensureRunning());
            assertEquals(2, launches.get());
            supervisor.ensureRunning();
            await(() -> supervisor.endpoint() != null);
            second.destroy();
            await(supervisor::failed);
            assertNull(transfer.endpoint());
            assertNull(supervisor.endpoint());
            assertTrue(core.stopped.await(2, TimeUnit.SECONDS));
        } finally { transfer.close(); supervisor.close(); first.destroy(); second.destroy(); core.destroy(); }
    }
}
