package tv.flick.local;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.LayoutInflater;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;

/** Native rendering of the shared 1280 x 720 startup composition. */
final class StartupView extends FrameLayout {
    private final TextView status;
    private final TextView version;
    private final Button retry;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF logoBounds = new RectF(-56, -56, 56, 56);
    private final RectF ringBounds = new RectF(-74.5f, -74.5f, 74.5f, 74.5f);
    private final Path star = new Path();
    private final Shader logoGradient = new LinearGradient(-40, -56, 40, 56,
            new int[]{0x3b9b8cff, 0x1471d9e9}, null, Shader.TileMode.CLAMP);
    private final Shader glow = new RadialGradient(0, 0, 112,
            new int[]{0x436f63e8, 0x006f63e8}, null, Shader.TileMode.CLAMP);
    private Shader background;
    private boolean loading = true;

    StartupView(Context context, Runnable onRetry) {
        super(context);
        setWillNotDraw(false);
        setBackgroundColor(Color.rgb(9, 12, 24));
        setClickable(true);
        LayoutInflater.from(context).inflate(R.layout.startup, this, true);
        status = findViewById(R.id.startup_status);
        version = findViewById(R.id.startup_version);
        retry = findViewById(R.id.startup_retry);
        status.setText(context.getString(R.string.startup_loading, context.getString(R.string.product_name)));
        version.setText(context.getString(R.string.startup_version_label, context.getString(R.string.app_version)));
        retry.setOnClickListener(view -> onRetry.run());
        star.moveTo(0, -29);
        star.quadTo(7, -7, 29, 0);
        star.quadTo(7, 7, 0, 29);
        star.quadTo(-7, 7, -29, 0);
        star.quadTo(-7, -7, 0, -29);
        star.close();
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
                MeasureSpec.makeMeasureSpec(Math.round(32 * scale), MeasureSpec.EXACTLY));
        version.measure(MeasureSpec.makeMeasureSpec(textWidth, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(Math.round(20 * scale), MeasureSpec.EXACTLY));
        retry.measure(MeasureSpec.makeMeasureSpec(Math.round(140 * scale), MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(Math.round(48 * scale), MeasureSpec.EXACTLY));
    }

    @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        float scale = scale();
        layoutCentered(status, getHeight() / 2f + 60 * scale);
        layoutCentered(version, getHeight() / 2f + 102 * scale);
        layoutCentered(retry, getHeight() / 2f + 144 * scale);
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
        canvas.translate(getWidth() / 2f, getHeight() / 2f - 44 * scale);
        canvas.scale(scale, scale);
        paint.setShader(glow);
        canvas.drawCircle(0, 0, 112, paint);
        paint.setShader(logoGradient);
        canvas.drawRoundRect(logoBounds, 34, 34, paint);
        paint.setShader(null);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(1);
        paint.setColor(0x8c9b8cff);
        canvas.drawRoundRect(logoBounds, 34, 34, paint);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xff9b8cff);
        canvas.drawPath(star, paint);
        if (loading) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(3);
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
