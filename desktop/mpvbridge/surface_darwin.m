//go:build darwin && cgo

// macOS native video under the transparent Wails WKWebView.
#import <Cocoa/Cocoa.h>
#import <OpenGL/OpenGL.h>
#import <OpenGL/gl3.h>
#include <dlfcn.h>
#include <stdio.h>
#include "native.h"

@interface FlickMPVView : NSOpenGLView
@property(nonatomic, assign) flick_mpv *player;
@end
@implementation FlickMPVView
- (BOOL)isOpaque { return YES; }
- (NSView*)hitTest:(NSPoint)point { return nil; }
- (void)drawRect:(NSRect)rect {
    flick_mpv *p=self.player;
    if(!p||!p->render)return;
    atomic_store(&p->update_pending,0);
    [[self openGLContext] makeCurrentContext];
    NSRect pixels=[self convertRectToBacking:self.bounds];
    if(pixels.size.width<1||pixels.size.height<1)return;
    mpv_gl_fbo fbo={0,(int)pixels.size.width,(int)pixels.size.height,0};
    int flip=1,block=0;
    mpv_render_param params[]={{3,&fbo},{4,&flip},{12,&block},{0,NULL}};
    uint64_t flags=flick_api.render_update(p->render);
    int result=flick_api.render(p->render,params);
    [[self openGLContext] flushBuffer];
    flick_api.render_report_swap(p->render);
    if(result>=0&&(flags&1)) atomic_store(&p->rendered,1);
}
@end
static void on_main(dispatch_block_t block) {
    if([NSThread isMainThread])block();else dispatch_sync(dispatch_get_main_queue(),block);
}
static void *glsymbol(void *unused,const char *name){
    (void)unused;
    return dlsym(RTLD_DEFAULT,name);
}
static void update(void *opaque){
    FlickMPVView *view=(__bridge FlickMPVView*)opaque;
    flick_mpv *p=view.player;
    if(!p||atomic_exchange(&p->update_pending,1))return;
    // A copied block retains the view. Close clears its player pointer on the
    // main queue before freeing the render context and native handle.
    dispatch_async(dispatch_get_main_queue(),^{if(view.player)[view setNeedsDisplay:YES];});
}
int flick_surface_prepare(flick_mpv*p,char*error,int n){
    if(flick_api.set_option_string(p->handle,"vo","libmpv")<0){
        snprintf(error,n,"libmpv renderer unavailable");return 0;
    }
    return 1;
}
int flick_surface_attach(flick_mpv*p,char*error,int n){
    __block int ok=0;
    on_main(^{
        NSWindow *window=NSApp.mainWindow ?: NSApp.keyWindow;
        NSView *parent=window.contentView;
        if(!parent){snprintf(error,n,"Native WebView window not ready");return;}
        NSOpenGLPixelFormatAttribute attrs[]={NSOpenGLPFAOpenGLProfile,NSOpenGLProfileVersion3_2Core,NSOpenGLPFAAccelerated,NSOpenGLPFADoubleBuffer,NSOpenGLPFAColorSize,24,0};
        NSOpenGLPixelFormat *format=[[NSOpenGLPixelFormat alloc]initWithAttributes:attrs];
        if(!format){snprintf(error,n,"Could not create OpenGL pixel format");return;}
        FlickMPVView *view=[[FlickMPVView alloc]initWithFrame:parent.bounds pixelFormat:format];
        [format release];
        if(!view){snprintf(error,n,"Could not create native video view");return;}
        [view setWantsBestResolutionOpenGLSurface:YES];
        [view setAutoresizingMask:NSViewWidthSizable|NSViewHeightSizable];
        view.player=p;
        [parent addSubview:view positioned:NSWindowBelow relativeTo:nil];
        p->surface=(__bridge void*)view;
        [[view openGLContext] makeCurrentContext];
        GLint interval=1;
        [[view openGLContext] setValues:&interval forParameter:NSOpenGLCPSwapInterval];
        mpv_gl_init init={glsymbol,NULL};
        mpv_render_param params[]={{1,(void*)"opengl"},{2,&init},{0,NULL}};
        int r=flick_api.render_create(&p->render,p->handle,params);
        if(r<0){snprintf(error,n,"libmpv OpenGL renderer: %s",flick_api.error_string(r));return;}
        flick_api.render_set_update(p->render,update,(__bridge void*)view);
        ok=1;
    });
    return ok;
}
void flick_surface_pump(flick_mpv*p){(void)p;}
void flick_surface_before_close(flick_mpv*p){
    if(!p->surface)return;
    on_main(^{
        FlickMPVView *view=(__bridge FlickMPVView*)p->surface;
        if(p->render){
            flick_api.render_set_update(p->render,NULL,NULL);
            [[view openGLContext] makeCurrentContext];
            flick_api.render_free(p->render);p->render=NULL;
        }
        view.player=NULL;[view removeFromSuperview];[view release];p->surface=NULL;
        [NSOpenGLContext clearCurrentContext];
    });
}
void flick_surface_after_close(flick_mpv*p){(void)p;}
