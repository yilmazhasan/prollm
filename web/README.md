# prollm website

The site and playground, deployed on Vercel. Plain HTML, CSS and JavaScript in `public/`, with no build step.

The playground sends requests straight from the visitor's browser to the provider they choose, with their own key.
Answers are Markdown: `public/vendor/marked.js` (`lib/marked.esm.js` of marked 18.3.0, unchanged) splits the text up, and
`public/markdown.js` creates every element itself, so an answer can't add HTML or load images. The extension uses both files too. There is no server code, and the Content-Security-Policy in `vercel.json` only allows connections to those providers.

```sh
npm test                      # the request, streaming and command code
npx serve public              # try it locally
vercel deploy --prod          # deploy, from this directory
```
