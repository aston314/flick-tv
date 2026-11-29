package tv.flick.local;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;

final class StartupView extends FrameLayout {
    private final TextView status;
    private final Button retry;

    StartupView(Context context, Runnable onRetry) {
        super(context);
        LayoutInflater.from(context).inflate(tv.flick.local.R.layout.startup, this, true);
        status = findViewById(tv.flick.local.R.id.startup_status);
        retry = findViewById(tv.flick.local.R.id.startup_retry);
        retry.setOnClickListener(view -> onRetry.run());
    }

    void setStatus(String text, boolean loading) {
        status.setText(text);
        retry.setVisibility(loading ? View.GONE : View.VISIBLE);
    }
}
