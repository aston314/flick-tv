package server

import (
	"errors"
	"net/http"
	"regexp"
	"time"
)

var catalogTimezone = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$`)

// The browser supplies its local calendar date, so Android's Go process need
// not infer the device timezone from the host OS or ship another timezone DB.
func catalogRequestCalendar(r *http.Request, now time.Time) (time.Time, string, error) {
	date, zone := r.URL.Query().Get("date"), r.URL.Query().Get("timezone")
	if len(zone) > 80 || zone != "" && (!catalogTimezone.MatchString(zone) || date == "") {
		return time.Time{}, "", errors.New("无效的日历时区")
	}
	if date == "" {
		return now, zone, nil
	}
	day, err := time.Parse("2006-01-02", date)
	if err != nil {
		return time.Time{}, "", errors.New("无效的本地日期")
	}
	return day, zone, nil
}

func catalogWeekToDate(now time.Time) (string, string) {
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	daysSinceMonday := (int(day.Weekday()) + 6) % 7
	return day.AddDate(0, 0, -daysSinceMonday).Format("2006-01-02"), day.Format("2006-01-02")
}
