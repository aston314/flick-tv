package tv.flick.local;

import static org.junit.Assert.assertEquals;

import androidx.media3.datasource.HttpDataSource;
import java.io.IOException;
import java.util.Collections;
import org.junit.Test;

public final class NativeMedia3PlayerControllerTest {
    private static HttpDataSource.InvalidResponseCodeException httpError(int status) {
        // The status classifier never reads DataSpec; keep this a JVM test
        // without constructing Android Uri or a player / view instance.
        return new HttpDataSource.InvalidResponseCodeException(
                status, "Not Found", null, Collections.emptyMap(), null, new byte[0]);
    }

    @Test public void playlistAndSegmentStatusSurviveWrappedPlaybackFailures() {
        assertEquals(404, NativeMedia3PlayerController.playbackHttpStatus(httpError(404)));
        assertEquals(410, NativeMedia3PlayerController.playbackHttpStatus(
                new IOException("segment failed", new IOException("wrapped", httpError(410)))));
        assertEquals(503, NativeMedia3PlayerController.playbackHttpStatus(httpError(503)));
    }

    @Test public void decoderAndTextOnlyErrorsAreNotMistakenForAnExpiredLink() {
        assertEquals(0, NativeMedia3PlayerController.playbackHttpStatus(
                new IOException("404 appears in a file name")));
        assertEquals(0, NativeMedia3PlayerController.playbackHttpStatus(null));
        Throwable cycle = new IOException() {
            @Override public synchronized Throwable getCause() { return this; }
        };
        assertEquals(0, NativeMedia3PlayerController.playbackHttpStatus(cycle));
    }
}
