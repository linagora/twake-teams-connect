# What a browser shows and runs under the headers of a file URL

Which headers let a browser show a PDF and an image served at a file URL, while it runs nothing the file holds? A run in Chrome on 2026-12-12, before #124 set the headers in code.

## The run

- The maintainer's Chrome on macOS, driven through Claude in Chrome on 2026-12-12; its version was not recorded.
- A local Node server on 127.0.0.1 served four files with `Content-Disposition: inline`:
  - a one-page PDF that shows "PDF OK";
  - a PNG of 240×120 pixels;
  - an SVG and an HTML page, each with a script that sets `document.title` to a value ending in "SCRIPT RAN".
- Every answer carried `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. Three sets of headers differed only in their `Content-Security-Policy`:
  - a: `sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'`;
  - b: the same policy without `sandbox`;
  - c: none.

## What Chrome did

| File | Set a | Set b | Set c |
| ---- | ----- | ----- | ----- |
| PDF | shown | shown | shown |
| PNG | shown | not tried | not tried |
| SVG | no script ran: its title stayed empty | not tried | not tried |
| HTML | no script ran: its title stayed "HTML" | not tried | the script ran: "HTML SCRIPT RAN" |

The PDF viewer drew the page between three and ten seconds after the navigation under every set, and showed a blank page before: the delay does not depend on the policy.

## What follows, and what was not checked

- The file URLs send set a's headers on every answer, a file or a page (#124). Since 2026-12-26, a page goes with the policy of the bridge's other pages in the place of set a's (#479).
- Not checked: Firefox, Safari and Edge, the PDF viewer of each under `sandbox` included, and a download under `Content-Disposition: attachment`. The dev trial of #82 opens a PDF from Teams in the maintainer's browsers.
