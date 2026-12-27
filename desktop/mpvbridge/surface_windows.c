//go:build windows && cgo

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include <wchar.h>
#include "native.h"
static BOOL CALLBACK locate(HWND window,LPARAM data){
    DWORD pid=0;GetWindowThreadProcessId(window,&pid);
    if(pid!=GetCurrentProcessId()||!IsWindowVisible(window)||GetWindow(window,GW_OWNER))return TRUE;
    wchar_t title[256];GetWindowTextW(window,title,256);
    if(wcsstr(title,L"Flick")){*(HWND*)data=window;return FALSE;}
    return TRUE;
}
int flick_surface_prepare(flick_mpv*p,char*error,int n){
    HWND parent=NULL;EnumWindows(locate,(LPARAM)&parent);
    if(!parent){snprintf(error,n,"Native Flick window not found");return 0;}
    RECT r;GetClientRect(parent,&r);
    HWND view=CreateWindowExW(WS_EX_NOACTIVATE,L"STATIC",L"",WS_CHILD|WS_VISIBLE|WS_CLIPSIBLINGS|SS_BLACKRECT,0,0,r.right,r.bottom,parent,NULL,GetModuleHandleW(NULL),NULL);
    if(!view){snprintf(error,n,"Could not create native video window");return 0;}
    p->surface=(void*)view;p->parent=(void*)parent;
    SetWindowPos(view,HWND_BOTTOM,0,0,r.right,r.bottom,SWP_NOACTIVATE);
    char wid[32];snprintf(wid,sizeof(wid),"%u",(unsigned)(uintptr_t)view);
    if(flick_api.set_option_string(p->handle,"wid",wid)<0||
       flick_api.set_option_string(p->handle,"vo","gpu")<0||
       flick_api.set_option_string(p->handle,"gpu-context","d3d11")<0){
        snprintf(error,n,"Could not configure embedded libmpv video output");return 0;
    }
    return 1;
}
int flick_surface_attach(flick_mpv*p,char*error,int n){(void)p;(void)error;(void)n;return 1;}
void flick_surface_pump(flick_mpv*p){
    MSG msg;while(PeekMessageW(&msg,NULL,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}
    if(!p->surface||!p->parent)return;
    RECT r,child;GetClientRect((HWND)p->parent,&r);GetClientRect((HWND)p->surface,&child);
    if(r.right!=child.right||r.bottom!=child.bottom)
        SetWindowPos((HWND)p->surface,HWND_BOTTOM,0,0,r.right,r.bottom,SWP_NOACTIVATE);
    char*configured=flick_api.get_property_string(p->handle,"vo-configured");
    if(configured){if(strcmp(configured,"yes")==0)atomic_store(&p->rendered,1);flick_api.free(configured);}
}
void flick_surface_before_close(flick_mpv*p){(void)p;}
void flick_surface_after_close(flick_mpv*p){
    if(p->surface){DestroyWindow((HWND)p->surface);p->surface=NULL;}
}
