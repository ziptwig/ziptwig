# Initial GeoLite2 download: plan

Reuse the CLI's validated archive and atomic rename in the Bun startup adapter. Use a request lookup closure to switch readers after a background download. Avoid disk access in the redirect handler and keep credentials out of errors. Roll back by removing the license and mirror settings and supplying a local file.

Check startup against a loopback mirror and synthetic MMDB. Keep tracking exclusions, storage and the Worker independent of this native service.
