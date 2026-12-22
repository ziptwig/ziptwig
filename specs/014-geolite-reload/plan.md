# Live GeoLite2 replacement: plan

Check file identity and modification time outside the request path. Swap the in-memory lookup only after loading a replacement. Serialize refreshes, keep the watcher from extending process lifetime and never log file paths or addresses. No database or Worker changes. To roll back a dataset, atomically restore the previous MMDB.

Exercise rename, failed replacement and recovery with a synthetic City database in one running process.
