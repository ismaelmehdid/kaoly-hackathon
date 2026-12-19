# Dispatch page

React + shadcn/ui source of the page served by `dispatch/app.py` at `/`. The Python server does not build it, so commit the build too.

```
npm install
npm run build   # writes index.html and assets/ into ../dispatch/web
```

`city.js` and `vendor/` in `dispatch/web` are not part of this build. The page loads `city.js` at run time. Without it (or without WebGL) only the 3D view is missing: requests, quotes and connections still work.
