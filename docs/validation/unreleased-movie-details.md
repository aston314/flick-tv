# Unreleased movie details

Date: 2026-12-04. Movie details with a future TMDB release date or an explicit
Planned / In Production / Post Production status show 尚未上映 and the expected
date. If the status confirms an unreleased title but no future date is known,
the message says 上映日期待定. Movie playback and torrent-search actions are
absent; both source entry methods also reject this state without network work.

The notice is a readable focus region, not a disabled playback button. It is
the initial TV focus target and connects to overview, actors, collection and
recommendations through the existing detail graph. Returning Up reveals the
hero. Released/date-unknown titles retain their existing actions; TV episode
availability retains its existing independent air-date rule.

`scripts/validate.sh` passed Go tests, JS syntax, 196 JS behavior tests, 3 Python
tests and whitespace checks. New behavior tests cover future/today/unknown
dates, explicit unreleased statuses, movie/TV separation, absent actions,
no resolver calls and notice/cast focus movement. A shared browser fixture
with a controlled future date showed the release notice and no playback/search
buttons; Down reached the actor and Up restored the notice and top content.

This source change is after preview.33 and has not been packaged or installed
on 117. The watched/rating/country/language update is installed as preview.33.
