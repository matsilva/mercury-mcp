# The zine

`index.html` is a single interactive page: static HTML, CSS, inline SVG, and a little script, with Newsreader and Shantell Sans from Google Fonts. Open it in a browser, type the code on the card to approve it, then try to break the approval.

The card's code is the first 8 hex digits of a SHA-256 of the proposal, computed in the browser, so changing the amount changes the code. It models the server's check; it does not call the server.

`zine.png` is a 1200px-wide, 2x screenshot of `index.html?state=approved`, which opens the page already approved.

The zine is unofficial and uses no Mercury logos or proprietary fonts. Its palette is only loosely inspired by Mercury's look.
