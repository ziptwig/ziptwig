<script setup lang="ts">
import { ArrowRight, BookOpen, Coffee, Link2, Music, Tent } from '@lucide/vue'
import RedirectBenchmark from './RedirectBenchmark.vue'
</script>

<template>
  <main class="landing">
    <section class="intro" aria-labelledby="headline">
      <div class="lead">
        <h1 id="headline">Short links on<br>your own domain.</h1>
        <p>ZipTwig is a URL shortener you <a href="/deploy/">host on your own server or Cloudflare Workers</a>. Change where a short link goes after you share it, and decide whether to record visits.</p>
        <nav class="actions" aria-label="Start using ZipTwig">
          <a class="primary" href="/guide/getting-started">Run locally</a>
          <a href="/api/"><BookOpen :size="19" aria-hidden="true" /> API reference</a>
        </nav>
        <a class="launch-badge" href="https://www.producthunt.com/products/ziptwig?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-ziptwig">
          <img src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1394476&amp;theme=light" alt="ZipTwig on Product Hunt" width="250" height="54" referrerpolicy="no-referrer" />
        </a>
      </div>
      <figure class="ticket">
        <h2><Link2 :size="21" aria-hidden="true" /> Example links with ZipTwig</h2>
        <ul translate="no">
          <li><Coffee :size="22" aria-hidden="true" /><span>sip.test<strong>/menu</strong></span></li>
          <li><Music :size="22" aria-hidden="true" /><span>amp.test<strong>/tickets</strong></span></li>
          <li><Tent :size="22" aria-hidden="true" /><span>trek.test<strong>/map</strong></span></li>
        </ul>
        <figcaption class="stub">
          <a href="/guide/links#use-a-custom-domain">Use your own domain <ArrowRight :size="18" aria-hidden="true" /></a>
        </figcaption>
      </figure>
    </section>
    <section class="performance" aria-labelledby="speed">
      <div>
        <h2 id="speed">Keep redirects fast with tracking on</h2>
        <p>ZipTwig served <strong>3,935 tracked redirects per second</strong>, 2.4 times as many as YOURLS, the next fastest server in this test.</p>
        <p>Eight clients opened the same link on one local Docker host. All four servers recorded every visit. The p95 time shows how quickly 95% of requests finished.</p>
        <a href="/guide/performance#test-setup">See full results and methodology <ArrowRight :size="18" aria-hidden="true" /></a>
      </div>
      <RedirectBenchmark />
    </section>
    <nav class="topics" aria-labelledby="next">
      <div>
        <h2 id="next">After your first link</h2>
        <p>If you use Shlink, <a href="/guide/compatibility">check how ZipTwig differs from the Shlink 5.2.1 API</a> and test your client before switching. You can <a href="/guide/migration">import your links</a> into a separate database.</p>
      </div>
      <ul>
        <li><a href="/guide/links#route-a-campaign-to-another-destination">Route a campaign</a><span>Send email visitors to a different page using a query parameter.</span></li>
        <li><a href="/guide/analytics#control-what-you-collect">Choose what to track</a><span>Count visits without storing referrers or user agents.</span></li>
        <li><a href="/guide/security#put-the-server-behind-a-reverse-proxy">Go live on your domain</a><span>Set up HTTPS, trusted hosts and redirect caching.</span></li>
      </ul>
    </nav>
  </main>
</template>

<style scoped>
.landing { width: min(1192px, 88%); margin: auto; }
.intro, .performance, .topics { display: grid; align-items: center; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 6%; }
.intro { padding: clamp(56px, 5.8vw, 88px) 0; }
h1 { font-size: clamp(40px, 5.3vw, 72px); line-height: 1.04; letter-spacing: -.04em; font-weight: 780; }
.lead > p, .topics p { max-width: 485px; font-size: clamp(18px, 1.4vw, 20px); line-height: 1.55; color: var(--vp-c-text-2); letter-spacing: -.015em; margin-top: 24px; text-wrap: pretty; }
.lead p a, .topics p a { text-decoration: underline; text-underline-offset: .17em; }
.lead p a:hover { color: var(--vp-c-brand-1); }
.actions, .actions a, .ticket h2, .ticket li, .stub a { display: flex; align-items: center; }
.actions { gap: 30px; margin-top: 34px; }
.actions a { gap: 9px; font-weight: 680; min-height: 52px; }
.actions .primary { color: white; background: var(--vp-c-brand-3); padding: 0 26px; border-radius: 9px; }
.actions .primary:hover { background: #10369b; }
.launch-badge { display: block; width: fit-content; margin-top: 24px; }
a:not(.primary):hover { text-decoration: underline; text-underline-offset: .22em; }
.ticket { --stack-angle: 5deg; position: relative; isolation: isolate; min-width: 0; margin: 0 12px; color: #122443; }
.ticket::before, .ticket::after { content: ''; position: absolute; inset: 0; z-index: -1; border-radius: 18px; }
.ticket::before { background: #ff7445; transform: rotate(var(--stack-angle)); }
.ticket::after { background: linear-gradient(#193868 30%, #a6c6ef 30%); transform: rotate(calc(var(--stack-angle) / 2)); }
.ticket h2, .ticket li, .stub { padding-inline: clamp(18px, 2.5vw, 38px); gap: 16px; }
.ticket h2 { background: #193868; color: white; border-radius: 18px 18px 0 0; padding-block: 22px; font-size: 18px; font-weight: 650; }
.ticket ul, .stub { background: #c1dcff; }
.ticket li { padding-block: clamp(15px, 1.6vw, 24px); font: 500 clamp(18px, 1.8vw, 25px)/1.4 var(--vp-font-family-mono); letter-spacing: -.035em; overflow-wrap: anywhere; }
.ticket li + li { border-top: 1px dashed #7da6da; }
.ticket svg { flex: none; }
.ticket strong { color: #143fb3; font-weight: 600; }
.stub { position: relative; border-top: 2px dashed #7da6da; border-radius: 0 0 18px 18px; padding-block: 12px; }
/* Extend the cutouts past the rotated backing sheets. */
.stub::before, .stub::after { content: ''; position: absolute; top: -10px; width: 25px; height: 18px; background: var(--vp-c-bg); border-radius: 0 9px 9px 0; }
.stub::before { left: -16px; }
.stub::after { right: -16px; transform: rotate(180deg); }
.stub a { width: fit-content; min-height: 44px; gap: 10px; font-weight: 680; color: #143fb3; }
.stub a:hover { color: #102749; }
.stub a:focus-visible { outline-color: #123aa5; }
.performance, .topics { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); border-top: 1px solid var(--vp-c-divider); padding: 56px 0; }
.performance h2, .topics h2 { font-size: clamp(32px, 3vw, 42px); font-weight: 720; line-height: 1.1; }
.performance p { margin-top: 14px; color: var(--vp-c-text-2); line-height: 1.55; text-wrap: pretty; }
.performance p:first-of-type { font-size: 19px; color: var(--vp-c-text-1); }
.performance a { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; margin-top: 8px; font-weight: 680; color: var(--vp-c-brand-1); }
.performance svg { flex: none; }
.topics { align-items: start; }
.topics p { font-size: 17px; margin-top: 16px; }
.topics a { color: var(--vp-c-brand-1); font-weight: 650; }
.topics ul { display: grid; gap: 18px; }
.topics li { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 18px; line-height: 1.55; }
.topics li span { color: var(--vp-c-text-2); }
.topics li a { padding-block: 10px; margin-block: -10px; }
@media (max-width: 960px) {
  .landing { width: 91%; }
  .intro, .performance, .topics { gap: 4%; }
  .intro { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ticket { margin-inline: 5px; }
  .actions { gap: 18px; }
  .topics li { grid-template-columns: 1fr; gap: 5px; }
}
@media (max-width: 780px) {
  .landing { width: min(88%, 535px); }
  .intro, .performance, .topics { grid-template-columns: minmax(0, 1fr); gap: 30px; padding: 44px 0; }
  .intro { gap: 45px; padding-bottom: 60px; }
  h1 { font-size: clamp(34px, 10.3vw, 58px); }
  .lead > p { margin-top: 17px; font-size: 17px; }
  .actions { margin-top: 24px; gap: 20px; }
  .actions .primary { padding-inline: 16px; }
  .ticket h2 { padding-block: 17px; font-size: 16px; }
  .stub { padding-block: 8px; }
}
@media (max-width: 390px) {
  .actions { gap: 14px; }
  .actions svg { display: none; }
}
@media (max-width: 359px) {
  .ticket { margin-inline: 0; }
  .ticket h2, .ticket li, .stub { padding-inline: 14px; gap: 10px; }
}
</style>
