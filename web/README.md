# prollm website

The site and playground, deployed on Vercel. Plain HTML, CSS and JavaScript in `public/`, with no build step.

The playground sends requests straight from the visitor's browser to the provider they choose, with their own key.
There is no server code, and the Content-Security-Policy in `vercel.json` only allows connections to those providers.

```sh
npm test                      # the request, streaming and command code
npx serve public              # try it locally
vercel deploy --prod          # deploy, from this directory
```
