package is.xyz.mpv;

import android.content.Context;
import android.graphics.Bitmap;
import android.view.Surface;

import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Small Java surface for the pinned mpv-android libplayer JNI binary.
 *
 * Text subtitle cues are rendered by the WebView. Bitmap tracks such as PGS
 * stay on libmpv's video surface because they cannot be represented as text.
 */
public final class MPVLib {
    static {
        System.loadLibrary("mpv");
        System.loadLibrary("player");
    }

    private MPVLib() {}

    public static native void create(Context appContext);
    public static native void init();
    public static native void destroy();
    public static native void attachSurface(Surface surface);
    public static native void detachSurface();
    public static native void command(String[] command);
    public static native int setOptionString(String name, String value);
    public static native Bitmap grabThumbnail(int dimension);
    public static native Integer getPropertyInt(String property);
    public static native void setPropertyInt(String property, int value);
    public static native Double getPropertyDouble(String property);
    public static native void setPropertyDouble(String property, double value);
    public static native Boolean getPropertyBoolean(String property);
    public static native void setPropertyBoolean(String property, boolean value);
    public static native String getPropertyString(String property);
    public static native void setPropertyString(String property, String value);
    public static native void observeProperty(String property, int format);

    private static final CopyOnWriteArrayList<EventObserver> OBSERVERS =
            new CopyOnWriteArrayList<>();

    public static void addObserver(EventObserver observer) {
        OBSERVERS.addIfAbsent(observer);
    }

    public static void removeObserver(EventObserver observer) {
        OBSERVERS.remove(observer);
    }

    public static void eventProperty(String property) {
        for (EventObserver observer : OBSERVERS) observer.eventProperty(property);
    }

    public static void eventProperty(String property, long value) {
        for (EventObserver observer : OBSERVERS) observer.eventProperty(property, value);
    }

    public static void eventProperty(String property, boolean value) {
        for (EventObserver observer : OBSERVERS) observer.eventProperty(property, value);
    }

    public static void eventProperty(String property, double value) {
        for (EventObserver observer : OBSERVERS) observer.eventProperty(property, value);
    }

    public static void eventProperty(String property, String value) {
        for (EventObserver observer : OBSERVERS) observer.eventProperty(property, value);
    }

    public static void event(int eventId) {
        for (EventObserver observer : OBSERVERS) observer.event(eventId);
    }

    public static void logMessage(String prefix, int level, String text) {
        for (EventObserver observer : OBSERVERS) observer.logMessage(prefix, level, text);
    }

    public interface EventObserver {
        void eventProperty(String property);
        void eventProperty(String property, long value);
        void eventProperty(String property, boolean value);
        void eventProperty(String property, String value);
        void eventProperty(String property, double value);
        void event(int eventId);
        default void logMessage(String prefix, int level, String text) {}
    }

    public static final class MpvFormat {
        public static final int MPV_FORMAT_NONE = 0;
        public static final int MPV_FORMAT_STRING = 1;
        public static final int MPV_FORMAT_FLAG = 3;
        public static final int MPV_FORMAT_INT64 = 4;
        public static final int MPV_FORMAT_DOUBLE = 5;

        private MpvFormat() {}
    }

    public static final class MpvEvent {
        public static final int MPV_EVENT_SHUTDOWN = 1;
        public static final int MPV_EVENT_START_FILE = 6;
        public static final int MPV_EVENT_END_FILE = 7;
        public static final int MPV_EVENT_FILE_LOADED = 8;
        public static final int MPV_EVENT_SEEK = 20;
        public static final int MPV_EVENT_PLAYBACK_RESTART = 21;
        public static final int MPV_EVENT_VIDEO_RECONFIG = 17;

        private MpvEvent() {}
    }
}
