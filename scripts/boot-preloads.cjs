'use strict';

// In Chromium the shared engine's document.write chain can stop discovery of
// the remaining parser-blocking scripts. Advertise the exact compiled URLs
// before the chain, without moving any executable tags or changing CSS order.
function preloadBootAssets(html) {
  const start = html.indexOf('WRShared.loadMany(WR_SHARED_FILES)');
  if (start < 0) return html;
  const { load } = require('cheerio');
  const $ = load(html.slice(start), null, false);
  const links = new Set();
  $('script[src]:not([type], [async], [defer], [data-wr-defer]), link[rel="stylesheet"][href]:not([media], [data-wr-styles])').each((_, node) => {
    const script = node.name === 'script';
    const url = $(node).attr(script ? 'src' : 'href');
    if (!url || /^(?:[a-z]+:|\/\/)/i.test(url)) return;
    const preload = $('<link rel="preload">').attr({ as: script ? 'script' : 'style', href: url });
    links.add($.html(preload));
  });
  return html.replace('</head>', () => [...links, '</head>'].join('\n'));
}

module.exports = { preloadBootAssets };
