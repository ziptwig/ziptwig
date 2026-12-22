# Ordered visitor geolocation

Select an ordered list of native [Shlink strategies](https://getshlink.org/documentation/geolocating-visitors/). This extends 011-cloudflare-location and 014-geolite-reload.

- FR-001: Use the first successful result without combining fields. Continue on a miss, an unavailable provider or a lookup failure. Respect tracking settings and the trusted proxy boundary.
- FR-002: Only initialize selected strategies. Preserve implicit GeoLite2 for licenses, local files and mirrors. Reject unknown names at startup without exposing input.
