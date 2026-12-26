package tv.flick.local;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.LayoutInflater;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;

/** Native rendering of the shared 1280 x 720 startup composition. */
final class StartupView extends FrameLayout {
    // Matches the logical TV startup stack in ui/app.css.
    private static final int RING_SIZE = 144, LOGO_SIZE = 88;
    private static final float RING_STROKE = 2.5f;
    private static final int STATUS_GAP = 24, STATUS_HEIGHT = 32, VERSION_GAP = 10, VERSION_HEIGHT = 20;
    private static final int RETRY_GAP = 17, RETRY_HEIGHT = 50;
    private static final int STACK_HEIGHT = RING_SIZE + STATUS_GAP + STATUS_HEIGHT + VERSION_GAP + VERSION_HEIGHT;
    private static final float RING_RADIUS = (RING_SIZE - RING_STROKE) / 2f;
    private final TextView status;
    private final TextView version;
    private final Button retry;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF ringBounds = new RectF(-RING_RADIUS, -RING_RADIUS, RING_RADIUS, RING_RADIUS);
    private final Drawable logo;
    private final Shader glow = new RadialGradient(0, 0, LOGO_SIZE,
            new int[]{0x436f63e8, 0x006f63e8}, null, Shader.TileMode.CLAMP);
    private Shader background;
    private boolean loading = true;

    StartupView(Context context, Runnable onRetry) {
        super(context);
        setWillNotDraw(false);
        setBackgroundColor(Color.rgb(9, 12, 24));
        setClickable(true);
        logo = context.getDrawable(R.drawable.flick_mark);
        logo.setBounds(-LOGO_SIZE / 2, -LOGO_SIZE / 2, LOGO_SIZE / 2, LOGO_SIZE / 2);
        LayoutInflater.from(context).inflate(R.layout.startup, this, true);
        status = findViewById(R.id.startup_status);
        version = findViewById(R.id.startup_version);
        retry = findViewById(R.id.startup_retry);
        status.setText(context.getString(R.string.startup_loading, context.getString(R.string.product_name)));
        version.setText(context.getString(R.string.startup_version_label, context.getString(R.string.app_version)));
        retry.setOnClickListener(view -> onRetry.run());
    }

    void setStatus(String text, boolean loading) {
        this.loading = loading;
        status.setText(text);
        retry.setVisibility(loading ? View.GONE : View.VISIBLE);
        if (!loading) retry.requestFocus();
        invalidate();
    }

    private float scale() {
        return Math.max(.01f, Math.min(getMeasuredWidth() / 1280f, getMeasuredHeight() / 720f));
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        super.onMeasure(widthSpec, heightSpec);
        float scale = scale();
        status.setTextSize(TypedValue.COMPLEX_UNIT_PX, 22 * scale);
        version.setTextSize(TypedValue.COMPLEX_UNIT_PX, 14 * scale);
        retry.setTextSize(TypedValue.COMPLEX_UNIT_PX, 17 * scale);
        int textWidth = Math.max(1, getMeasuredWidth() - Math.round(80 * scale));
        status.measure(MeasureSpec.makeMeasureSpec(textWidth, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(Math.round(STATUS_HEIGHT * scale), MeasureSpec.EXACTLY));
        version.measure(MeasureSpec.makeMeasureSpec(textWidth, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(Math.round(VERSION_HEIGHT * scale), MeasureSpec.EXACTLY));
        retry.measure(MeasureSpec.makeMeasureSpec(Math.round(140 * scale), MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(Math.round(RETRY_HEIGHT * scale), MeasureSpec.EXACTLY));
    }

    @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        float scale = scale();
        float start = getHeight() / 2f - STACK_HEIGHT / 2f * scale;
        layoutCentered(status, start + (RING_SIZE + STATUS_GAP) * scale);
        layoutCentered(version, start + (RING_SIZE + STATUS_GAP + STATUS_HEIGHT + VERSION_GAP) * scale);
        layoutCentered(retry, start + (STACK_HEIGHT + RETRY_GAP) * scale);
    }

    private void layoutCentered(View child, float top) {
        int left = (getWidth() - child.getMeasuredWidth()) / 2;
        child.layout(left, Math.round(top), left + child.getMeasuredWidth(), Math.round(top) + child.getMeasuredHeight());
    }

    @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        if (width <= 0 || height <= 0) return;
        float radius = (float)Math.hypot(width / 2f, height * .65f);
        background = new RadialGradient(width / 2f, height * .35f, radius,
                new int[]{0xff1b2142, 0xff090c18, 0xff060711}, new float[]{0, .52f, 1}, Shader.TileMode.CLAMP);
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        paint.setStyle(Paint.Style.FILL);
        paint.setShader(background);
        canvas.drawRect(0, 0, getWidth(), getHeight(), paint);
        canvas.save();
        float scale = scale();
        canvas.translate(getWidth() / 2f, getHeight() / 2f + (RING_SIZE - STACK_HEIGHT) / 2f * scale);
        canvas.scale(scale, scale);
        paint.setShader(glow);
        canvas.drawCircle(0, 0, LOGO_SIZE, paint);
        logo.draw(canvas);
        paint.setShader(null);
        if (loading) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(RING_STROKE);
            paint.setColor(0x299b8cff);
            canvas.drawOval(ringBounds, paint);
            float angle = (SystemClock.uptimeMillis() % 1300) * 360f / 1300f;
            paint.setColor(0xff71d9e9);
            canvas.drawArc(ringBounds, angle - 90, 90, false, paint);
            paint.setColor(0xff9b8cff);
            canvas.drawArc(ringBounds, angle, 90, false, paint);
        }
        canvas.restore();
        if (loading && isShown() && getWindowVisibility() == View.VISIBLE) postInvalidateOnAnimation();
    }

    @Override protected void onVisibilityChanged(View view, int visibility) {
        super.onVisibilityChanged(view, visibility);
        if (visibility == View.VISIBLE) invalidate();
    }

    @Override protected void onWindowVisibilityChanged(int visibility) {
        super.onWindowVisibilityChanged(visibility);
        if (visibility == View.VISIBLE) invalidate();
    }
}
