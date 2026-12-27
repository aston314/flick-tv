#ifndef FLICK_MPV_NATIVE_H
#define FLICK_MPV_NATIVE_H
#include <stdint.h>
#include <stdatomic.h>

/* Minimal stable libmpv C ABI. The preview dynamically loads the packaged
   library, never a system-wide install or an arbitrary user-provided path. */
typedef struct mpv_handle mpv_handle;
typedef struct mpv_render_context mpv_render_context;
typedef struct { int event_id, error; uint64_t reply_userdata; void *data; } mpv_event;
typedef struct { int reason, error; } mpv_end_file_prefix;
typedef struct { int type; void *data; } mpv_render_param;
typedef struct { void *(*get_proc_address)(void*,const char*); void *ctx; } mpv_gl_init;
typedef struct { int fbo, w, h, internal_format; } mpv_gl_fbo;
typedef struct {
    mpv_handle *(*create)(void);
    int (*initialize)(mpv_handle*);
    void (*terminate_destroy)(mpv_handle*);
    int (*set_option_string)(mpv_handle*,const char*,const char*);
    int (*set_property_string)(mpv_handle*,const char*,const char*);
    char *(*get_property_string)(mpv_handle*,const char*);
    void (*free)(void*);
    int (*command_async)(mpv_handle*,uint64_t,const char**);
    mpv_event *(*wait_event)(mpv_handle*,double);
    const char *(*error_string)(int);
    unsigned long (*client_api_version)(void);
    int (*render_create)(mpv_render_context**,mpv_handle*,mpv_render_param*);
    void (*render_set_update)(mpv_render_context*,void(*)(void*),void*);
    uint64_t (*render_update)(mpv_render_context*);
    int (*render)(mpv_render_context*,mpv_render_param*);
    void (*render_report_swap)(mpv_render_context*);
    void (*render_free)(mpv_render_context*);
} flick_mpv_api;
extern flick_mpv_api flick_api;

typedef struct flick_mpv {
    mpv_handle *handle;
    void *surface;
    void *parent;
    mpv_render_context *render;
    atomic_int rendered;
    atomic_int update_pending;
    int headless;
    void *test_buffer;
} flick_mpv;

int flick_surface_prepare(flick_mpv*,char*,int);
int flick_surface_attach(flick_mpv*,char*,int);
void flick_surface_pump(flick_mpv*);
void flick_surface_before_close(flick_mpv*);
void flick_surface_after_close(flick_mpv*);
flick_mpv *flick_mpv_open(const char *library,int headless,const char *start,char *error,int error_size);
int flick_mpv_set(flick_mpv*,const char*,const char*);
char *flick_mpv_get(flick_mpv*,const char*);
void flick_mpv_free_string(char*);
int flick_mpv_cmd(flick_mpv*,const char**);
int flick_mpv_event(flick_mpv*,int *reason,int *error);
int flick_mpv_rendered(flick_mpv*);
void flick_mpv_pump(flick_mpv*);
void flick_mpv_close(flick_mpv*);
#endif
