//go:build (!darwin && !windows) || !cgo

package mpvbridge

import "errors"

type Engine struct{}

var unavailable = errors.New("桌面 libmpv 未编译进当前测试包")

func Open(string, bool, float64) (*Engine, error) { return nil, unavailable }
func (*Engine) Close()                            {}
func (*Engine) Set(string, string) error          { return unavailable }
func (*Engine) Get(string) string                 { return "" }
func (*Engine) Command(...string) error           { return unavailable }
func (*Engine) Event() (int, int, int)            { return 0, 0, 0 }
func (*Engine) Rendered() bool                    { return false }
func (*Engine) Pump()                             {}
func Supported() bool                             { return false }
