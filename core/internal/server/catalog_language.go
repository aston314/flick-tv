package server

import "context"

type catalogLanguageKey struct{}

func validUILanguage(v string) bool {
	return v == "system" || v == "zh-CN" || v == "zh-TW" || v == "en-US"
}

func validTMDBLanguage(v string) bool {
	return v == "zh" || v == "zh-CN" || v == "zh-TW" || v == "en-US"
}

// Only browsing requests use this context; source resolution retains its
// canonical language and explicit English metadata lookups.
func withCatalogLanguage(ctx context.Context, locale string) context.Context {
	if !validTMDBLanguage(locale) {
		return ctx
	}
	return context.WithValue(ctx, catalogLanguageKey{}, locale)
}

func catalogLanguage(ctx context.Context) string {
	v, _ := ctx.Value(catalogLanguageKey{}).(string)
	return v
}
