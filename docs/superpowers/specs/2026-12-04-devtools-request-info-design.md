# DevTools panel: which request produced this JSON

**Goal:** make it obvious which API call produced the JSON a tab shows. Before this, the
exact URL existed only inside the curl the copy button wrote to the clipboard.

## What shows it

1. **The request bar's placeholder** names the active tab's GET in place of the static example:
   `annotations/4521  —  type to search endpoints`, same style and suffix as before. The empty
   Page tab, and a two-step object still resolving, keep `queues?page_size=100`.
2. **An (i) on the active tab** (only the active one, only once it has a request) opens a
   popover, on click, listing every GET behind the JSON in order:
   - a **lookup** that only finds the object to show, with the link it follows: a queue's
     `schema` (Fields page), a queue's `inbox` (Emails page), `/organizations`'s
     `results[0].url` (all-documents page);
   - the **shown** request, with its status and time, or "No request: served from cache,
     fetched 12s ago" on a cache hit (`resourceCache`'s 60 s window);
   - the host, the auth header with the token masked, and for `/annotations/{id}/content` a
     note that the editor hides the duplicate `results` tree;
   - Copy URL and Copy as curl (redacted) for the shown request.
   It closes on a second click, Esc, a mousedown outside it, or a tab switch.

## Data

`Tab.requests: RequestStep[]` is written by `loadResource`: emptied when a load starts and
filled as each GET answers, failed ones included (`status`, or `failed` when the server never
answered). `getResource` now returns the HTTP `status`; lookups go through `getJson`, which
returns only the body, so a successful lookup has a time but no status. `resourceCache.fetchedAt`
gives a cache hit's age. Body size is not shown: `r.json()` gives no byte count, and
Content-Length is the compressed size, when it is sent at all.

After a save, the re-fetch that refills the editor becomes the tab's one `shown` step, and it
replaces the cached copy, which until then outlived the save: a reopen within 60 s showed the
pre-save object, and the popover would have called it a cache hit. The popover closes when
the tab it describes starts loading again or the page tab follows the page elsewhere.

New usage event: `sa_devtools_request_info` (popover opened).
