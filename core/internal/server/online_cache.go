package server

import (
	"context"
	"sync"
	"time"
)

const onlineCacheTTL = 15 * time.Second
const onlineCacheMaxBytes = 8 << 20
const onlineCacheMaxEntryBytes = 1 << 20
const onlineCacheMaxEntries = 32

type onlineLookupContextKey int

const (
	onlineFreshKey onlineLookupContextKey = iota
	onlineRequestKey
)

type onlineCacheEntry struct {
	data    []byte
	expires time.Time
}

// Only bounded, successful metadata lives here. Never store media bytes,
// errors, negative search results or a selected line's local manifest lease.
type onlineLookupCache struct {
	mu      sync.Mutex
	entries map[string]onlineCacheEntry
	bytes   int
	now     func() time.Time
}

func newOnlineLookupCache() *onlineLookupCache {
	return &onlineLookupCache{entries: make(map[string]onlineCacheEntry), now: time.Now}
}

func (c *onlineLookupCache) dropLocked(key string) {
	c.bytes -= len(c.entries[key].data)
	delete(c.entries, key)
}

func (c *onlineLookupCache) get(ctx context.Context, key string) ([]byte, bool) {
	if c == nil || ctx.Err() != nil {
		return nil, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	for k, v := range c.entries {
		if !now.Before(v.expires) {
			c.dropLocked(k)
		}
	}
	if fresh, _ := ctx.Value(onlineFreshKey).(bool); fresh {
		c.dropLocked(key)
		return nil, false
	}
	entry, ok := c.entries[key]
	if !ok {
		return nil, false
	}
	return append([]byte(nil), entry.data...), true
}

func (c *onlineLookupCache) put(ctx context.Context, key string, data []byte) {
	if c == nil || ctx.Err() != nil || len(data) == 0 || len(data) > onlineCacheMaxEntryBytes {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	for k, v := range c.entries {
		if !now.Before(v.expires) {
			c.dropLocked(k)
		}
	}
	c.dropLocked(key)
	for len(c.entries) >= onlineCacheMaxEntries || c.bytes+len(data) > onlineCacheMaxBytes {
		oldest := ""
		for k, v := range c.entries {
			if oldest == "" || v.expires.Before(c.entries[oldest].expires) {
				oldest = k
			}
		}
		if oldest == "" {
			return
		}
		c.dropLocked(oldest)
	}
	c.entries[key] = onlineCacheEntry{data: append([]byte(nil), data...), expires: now.Add(onlineCacheTTL)}
	c.bytes += len(data)
}

func (c *onlineLookupCache) stats() map[string]int {
	if c == nil {
		return map[string]int{"entries": 0, "bytes": 0}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return map[string]int{"entries": len(c.entries), "bytes": c.bytes}
}
