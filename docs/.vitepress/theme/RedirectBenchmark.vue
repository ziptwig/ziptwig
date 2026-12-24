<template>
  <table class="redirect-benchmark" aria-label="Tracked redirects with eight concurrent clients">
    <thead>
      <tr>
        <th scope="col">Server</th>
        <th scope="col">Redirects/s</th>
        <th scope="col"><abbr title="95th percentile response time">p95</abbr> (ms)</th>
      </tr>
    </thead>
    <tbody>
      <tr><th scope="row">ZipTwig</th><td>3,935</td><td>2.90</td></tr>
      <tr><th scope="row">YOURLS 1.10.6</th><td>1,648</td><td>7.11</td></tr>
      <tr><th scope="row">Kutt 3.2.7</th><td>173</td><td>54.17</td></tr>
      <tr><th scope="row">Shlink 5.2.1</th><td>169</td><td>52.67</td></tr>
    </tbody>
  </table>
</template>

<style scoped>
table.redirect-benchmark {
  display: table;
  width: 100%;
  margin: 0;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}
.redirect-benchmark tr { background: transparent; border: 0; }
.redirect-benchmark :is(th, td) {
  padding: 14px 16px;
  border: 0;
  border-bottom: 1px solid var(--vp-c-divider);
  background: transparent;
  text-align: right;
  font-size: 16px;
}
.redirect-benchmark th:first-child { text-align: left; }
.redirect-benchmark thead th { color: var(--vp-c-text-2); font-size: 15px; font-weight: 600; }
.redirect-benchmark tbody th { font-weight: 550; }
.redirect-benchmark tbody tr:first-child > * {
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  font-weight: 780;
}
@media (max-width: 520px) {
  .redirect-benchmark :is(th, td) { padding: 12px 5px; font-size: 14px; }
}
</style>
