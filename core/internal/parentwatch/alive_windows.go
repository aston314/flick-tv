package parentwatch

import "syscall"

var kernel32 = syscall.NewLazyDLL("kernel32.dll")
var openProcess = kernel32.NewProc("OpenProcess")
var waitForSingleObject = kernel32.NewProc("WaitForSingleObject")
var closeHandle = kernel32.NewProc("CloseHandle")

func alive(pid int) bool {
	handle, _, _ := openProcess.Call(0x00100000, 0, uintptr(pid)) // SYNCHRONIZE
	if handle == 0 {
		return false
	}
	defer closeHandle.Call(handle)
	status, _, _ := waitForSingleObject.Call(handle, 0)
	return status == 0x102 // WAIT_TIMEOUT means the process is still running.
}
