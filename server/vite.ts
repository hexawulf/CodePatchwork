// Compatibility barrel for production static helpers.
// Dev-only Vite middleware lives in ./viteDev.ts so production bundles never
// statically import vite or @vitejs/*.
export {
  htmlForPath,
  injectShareMeta,
  pathnameFromOriginalUrl,
  serveStatic,
  setCanonical,
  stripStaticIntro,
} from "./static";
