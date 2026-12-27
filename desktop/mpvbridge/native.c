//go:build (darwin || windows) && cgo

#include "native.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <dlfcn.h>
#endif

flick_mpv_api flick_api;
static void *module;
static void *symbol(const char *name) {
#ifdef _WIN32
    return (void*)GetProcAddress((HMODULE)module,name);
#else
    return dlsym(module,name);
#endif
}
static int load_api(const char *path,char *error,int n) {
    if (module) return 1;
#ifdef _WIN32
    wchar_t wide[32768];
    if (!MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,path,-1,wide,32768)) {
        snprintf(error,n,"invalid libmpv path"); return 0;
    }
    module=(void*)LoadLibraryExW(wide,NULL,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
#else
    module=dlopen(path,RTLD_LOCAL|RTLD_NOW);
#endif
    if (!module) {
#ifdef _WIN32
        DWORD code=GetLastError();
        snprintf(error,n,"Cannot load packaged libmpv (Windows error %lu)",(unsigned long)code);
#else
        const char *reason=dlerror();
        snprintf(error,n,"Cannot load packaged libmpv: %s",reason?reason:"unknown loader error");
#endif
        return 0;
    }
#define GET(field,name) do { *(void **)(&flick_api.field)=symbol(name); if (!flick_api.field) {snprintf(error,n,"Missing libmpv API: %s",name);goto fail;} } while(0)
    GET(create,"mpv_create"); GET(initialize,"mpv_initialize");
    GET(terminate_destroy,"mpv_terminate_destroy"); GET(set_option_string,"mpv_set_option_string");
    GET(set_property_string,"mpv_set_property_string"); GET(get_property_string,"mpv_get_property_string");
    GET(free,"mpv_free"); GET(command_async,"mpv_command_async"); GET(wait_event,"mpv_wait_event");
    GET(error_string,"mpv_error_string"); GET(client_api_version,"mpv_client_api_version");
    if ((flick_api.client_api_version() >> 16) != 2) {snprintf(error,n,"Unsupported libmpv ABI");goto fail;}
    GET(render_create,"mpv_render_context_create"); GET(render_set_update,"mpv_render_context_set_update_callback");
    GET(render_update,"mpv_render_context_update"); GET(render,"mpv_render_context_render");
    GET(render_report_swap,"mpv_render_context_report_swap"); GET(render_free,"mpv_render_context_free");
#undef GET
    return 1;
fail:
#ifdef _WIN32
    FreeLibrary((HMODULE)module);
#else
    dlclose(module);
#endif
    module=NULL; memset(&flick_api,0,sizeof(flick_api)); return 0;
}
flick_mpv *flick_mpv_open(const char *path,int headless,const char *start,char *error,int n) {
    if (!load_api(path,error,n))return NULL;
    flick_mpv *p=calloc(1,sizeof(*p));
    if (!p){snprintf(error,n,"Out of memory");return NULL;}
    atomic_init(&p->rendered,0);atomic_init(&p->update_pending,0);p->headless=headless;
    p->handle=flick_api.create();
    if(!p->handle){snprintf(error,n,"mpv_create failed");free(p);return NULL;}
    const char *options[][2]={
        {"config","no"},{"terminal","no"},{"input-default-bindings","no"},
        {"input-vo-keyboard","no"},{"input-cursor","no"},{"sub-auto","no"},{"audio-file-auto","no"},
        {"sub-visibility","no"},{"sid","no"},{"secondary-sid","no"},{"osd-level","0"},
        {"cache","no"},{"idle","yes"},{"keep-open","yes"},{"network-timeout","15"},
        {"start",start},{"hwdec",headless?"no":"auto-safe"}
    };
    for(unsigned i=0;i<sizeof(options)/sizeof(options[0]);i++) {
        int r=flick_api.set_option_string(p->handle,options[i][0],options[i][1]);
        if(r<0){snprintf(error,n,"mpv option %s: %s",options[i][0],flick_api.error_string(r));goto fail;}
    }
    // The minimal source build omits Lua/JavaScript and therefore has no
    // osc, ytdl or load-scripts options. Full builds must still disable them.
    // Only OPTION_NOT_FOUND is harmless for these three optional features.
    const char *optional_disabled[]={"osc","load-scripts","ytdl"};
    for(unsigned i=0;i<sizeof(optional_disabled)/sizeof(optional_disabled[0]);i++) {
        int r=flick_api.set_option_string(p->handle,optional_disabled[i],"no");
        if(r<0 && r!=-5){snprintf(error,n,"mpv option %s: %s",optional_disabled[i],flick_api.error_string(r));goto fail;}
    }
    if(headless){
        // The smoke test renders actual frames with the software render API.
        // vo=null does not exercise the subtitle renderer/property timing.
        flick_api.set_option_string(p->handle,"vo","libmpv");
        flick_api.set_option_string(p->handle,"ao","null");
    } else if(!flick_surface_prepare(p,error,n))goto fail;
    int r=flick_api.initialize(p->handle);
    if(r<0){snprintf(error,n,"mpv initialize: %s",flick_api.error_string(r));goto fail;}
    if(headless){
        mpv_render_param params[]={{1,(void*)"sw"},{0,NULL}};
        r=flick_api.render_create(&p->render,p->handle,params);
        if(r<0){snprintf(error,n,"CI libmpv software render context: %s",flick_api.error_string(r));goto fail;}
        p->test_buffer=calloc(1,320*180*4+63);
        if(!p->test_buffer){snprintf(error,n,"CI render frame allocation failed");goto fail;}
    } else if(!flick_surface_attach(p,error,n))goto fail;
    return p;
fail:
    flick_mpv_close(p);return NULL;
}
int flick_mpv_set(flick_mpv*p,const char*name,const char*value){return flick_api.set_property_string(p->handle,name,value);}
char*flick_mpv_get(flick_mpv*p,const char*name){return flick_api.get_property_string(p->handle,name);}
void flick_mpv_free_string(char*s){if(s)flick_api.free(s);}
int flick_mpv_cmd(flick_mpv*p,const char**args){return flick_api.command_async(p->handle,0,args);}
int flick_mpv_event(flick_mpv*p,int*reason,int*error){
    mpv_event *e=flick_api.wait_event(p->handle,0);
    *reason=-1;*error=0;
    if(!e)return 0;
    *error=e->error;
    if(e->event_id==7&&e->data){mpv_end_file_prefix *end=e->data;*reason=end->reason;*error=end->error;}
    return e->event_id;
}
int flick_mpv_rendered(flick_mpv*p){return atomic_load(&p->rendered);}
void flick_mpv_pump(flick_mpv*p){
    if(!p->headless){flick_surface_pump(p);return;}
    if(!p->render||!p->test_buffer)return;
    if(!(flick_api.render_update(p->render)&1))return;
    int size[2]={320,180};size_t stride=320*4;int block=0;
    void *pixels=(void*)(((uintptr_t)p->test_buffer+63)&~(uintptr_t)63);
    mpv_render_param params[]={{17,size},{18,(void*)"rgb0"},{19,&stride},{20,pixels},{12,&block},{0,NULL}};
    if(flick_api.render(p->render,params)>=0){atomic_store(&p->rendered,1);flick_api.render_report_swap(p->render);}
}
void flick_mpv_close(flick_mpv*p){
    if(!p)return;
    if(p->headless&&p->render){flick_api.render_free(p->render);p->render=NULL;}
    free(p->test_buffer);p->test_buffer=NULL;
    if(!p->headless)flick_surface_before_close(p);
    if(p->handle){flick_api.terminate_destroy(p->handle);p->handle=NULL;}
    if(!p->headless)flick_surface_after_close(p);
    free(p);
}
